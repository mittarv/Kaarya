import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

const SELECT_OPEN_EVENT = "hrms-select-open";

export type SelectOption = { value: string; label: string; description?: string };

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
  leadingIcon?: ReactNode;
  menuClassName?: string;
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
  searchable = false,
  compact = false,
  matchTrigger = false,
  leadingIcon,
  menuClassName,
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
  const typeaheadBufferRef = useRef("");
  const typeaheadTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({
    position: "fixed",
    visibility: "hidden",
  });

  const selected = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const showSearch = searchable || options.length > 12;

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return options;

    const startsWithMatches: SelectOption[] = [];
    const wordStartsWithMatches: SelectOption[] = [];
    const containsMatches: SelectOption[] = [];

    for (const option of options) {
      if (!option.value && !option.label) continue;
      const labelLower = option.label.toLowerCase();
      const descriptionLower = option.description?.toLowerCase() ?? "";
      const valueLower = option.value.toLowerCase();

      if (labelLower.startsWith(term)) {
        startsWithMatches.push(option);
      } else if (
        [labelLower, descriptionLower].some((text) =>
          text.split(/\s+/).some((word) => word.startsWith(term)),
        )
      ) {
        wordStartsWithMatches.push(option);
      } else if (
        labelLower.includes(term) ||
        descriptionLower.includes(term) ||
        valueLower.includes(term)
      ) {
        containsMatches.push(option);
      }
    }

    return [...startsWithMatches, ...wordStartsWithMatches, ...containsMatches];
  }, [options, query]);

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
      const gap = 6;
      const measured = menu?.scrollHeight ?? 0;
      const contentHeight =
        measured > 0 ? measured : Math.min(Math.max(visible.length, 1) * 44 + 16, 480);
      const spaceBelow = Math.max(0, window.innerHeight - trigger.bottom - gap - 8);
      const spaceAbove = Math.max(0, trigger.top - gap - 8);
      const openAbove = spaceBelow < Math.min(contentHeight, 160) && spaceAbove > spaceBelow;
      const maxHeight = Math.max(140, Math.min(contentHeight, openAbove ? spaceAbove : spaceBelow));
      const requestedWidth = matchTrigger
        ? Math.max(trigger.width, 120)
        : Math.max(trigger.width, 168);
      const width = Math.min(requestedWidth, Math.max(0, window.innerWidth - 16));
      const left = Math.min(Math.max(8, trigger.left), Math.max(8, window.innerWidth - width - 8));
      const top = openAbove ? Math.max(8, trigger.top - maxHeight - gap) : trigger.bottom + gap;
      setMenuStyle((prev) => {
        if (
          prev.top === top &&
          prev.left === left &&
          prev.width === width &&
          prev.maxHeight === maxHeight &&
          prev.visibility === "visible"
        ) {
          return prev;
        }
        return {
          position: "fixed",
          top,
          left,
          width,
          maxHeight,
          right: "auto",
          visibility: "visible",
        };
      });
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      place();
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, visible.length, query, matchTrigger]);

  useLayoutEffect(() => {
    if (!open || query) return;
    const menu = menuRef.current;
    const active = menu?.querySelector<HTMLButtonElement>("button.is-on");
    if (!menu || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    else if (bottom > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = bottom - menu.clientHeight;
    }
  }, [open, query]);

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

  useEffect(() => {
    if (!open || showSearch) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const char = event.key.toLowerCase();
        const matches = visible.filter(
          (opt) => opt.value && opt.label.toLowerCase().startsWith(char),
        );
        if (matches.length > 0) {
          const activeIndex = matches.findIndex((opt) => opt.value === value);
          const next = matches[(activeIndex + 1) % matches.length];
          if (next) {
            const btn = menuRef.current?.querySelector<HTMLButtonElement>(
              `button[data-value="${CSS.escape(next.value)}"]`,
            );
            btn?.focus();
            btn?.scrollIntoView({ block: "nearest" });
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, showSearch, visible, value]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      }
      return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const char = event.key.toLowerCase();
      if (typeaheadTimerRef.current) window.clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = window.setTimeout(() => {
        typeaheadBufferRef.current = "";
      }, 700);

      const prevBuffer = typeaheadBufferRef.current;
      let nextBuffer = prevBuffer + char;
      typeaheadBufferRef.current = nextBuffer;

      // When the same single character is pressed repeatedly, cycle through matching options
      if (prevBuffer.length === 1 && prevBuffer === char) {
        typeaheadBufferRef.current = char;
        const matches = options.filter(
          (opt) => opt.value && opt.label.toLowerCase().startsWith(char),
        );
        if (matches.length > 0) {
          const currentIndex = matches.findIndex((opt) => opt.value === value);
          const nextIndex = (currentIndex + 1) % matches.length;
          onChange(matches[nextIndex]!.value);
          return;
        }
      }

      let match = options.find(
        (opt) => opt.value && opt.label.toLowerCase().startsWith(nextBuffer),
      );

      if (!match && nextBuffer.length > 1) {
        match = options.find((opt) => opt.value && opt.label.toLowerCase().startsWith(char));
        typeaheadBufferRef.current = char;
      }

      if (match) {
        onChange(match.value);
      }
    }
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
        id={`${fieldId}-value`}
        name={name}
        value={value}
        required={required}
        tabIndex={-1}
        aria-hidden
        onChange={() => undefined}
      />
      <button
        type="button"
        id={fieldId}
        className="custom-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onKeyDown={handleTriggerKeyDown}
        onClick={() => {
          if (!disabled) setOpen((current) => !current);
        }}
      >
        {leadingIcon ? (
          <span className="custom-select-leading" aria-hidden>
            {leadingIcon}
          </span>
        ) : null}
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
              className={[
                "custom-select-menu",
                "is-portaled",
                className && !/\s/.test(className.trim()) ? `${className.trim()}-menu` : "",
                menuClassName,
              ]
                .filter(Boolean)
                .join(" ")}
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
                    placeholder="Search…"
                    aria-label="Search options"
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        const firstValid = visible.find((opt) => Boolean(opt.value)) || visible[0];
                        if (firstValid) {
                          pick(firstValid.value);
                        }
                      } else if (event.key === "ArrowDown") {
                        event.preventDefault();
                        const firstBtn = menuRef.current?.querySelector<HTMLButtonElement>(
                          "button[role='option']:not([disabled])",
                        );
                        firstBtn?.focus();
                      }
                    }}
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
                      data-value={option.value}
                      aria-selected={option.value === value}
                      className={option.value === value ? "is-on" : ""}
                      onClick={() => pick(option.value)}
                    >
                      <span className="custom-select-option-content">
                        <span className="custom-select-option-label">{option.label}</span>
                        {option.description ? (
                          <small className="custom-select-option-description">
                            {option.description}
                          </small>
                        ) : null}
                      </span>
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
