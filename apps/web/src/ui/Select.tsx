import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search } from "lucide-react";

const SELECT_OPEN_EVENT = "hrms-select-open";
const MENU_MAX_HEIGHT = 320;
const OPTION_HEIGHT = 41;
const SEARCH_THRESHOLD = 8;

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
};

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean;
  compact?: boolean;
  leadingIcon?: ReactNode;
  displayLabel?: string;
  menuMinWidth?: number;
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
  leadingIcon,
  displayLabel,
  menuMinWidth = 0,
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const typeaheadBufferRef = useRef("");
  const typeaheadTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [openAbove, setOpenAbove] = useState(false);
  const [query, setQuery] = useState("");
  const [validationMessage, setValidationMessage] = useState("");

  useEffect(() => {
    if (value || disabled || !required) setValidationMessage("");
  }, [value, disabled, required]);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({
    position: "fixed",
    visibility: "hidden",
  });

  const selected = useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  const showSearch = searchable || options.length > SEARCH_THRESHOLD;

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

  const enabledIndices = useMemo(
    () => visible.flatMap((option, index) => (option.disabled ? [] : [index])),
    [visible],
  );

  const moveHighlight = (step: 1 | -1) => {
    setHighlightedIndex((previous) => {
      const current = enabledIndices.indexOf(previous);
      if (current < 0) return (step === 1 ? enabledIndices[0] : enabledIndices.at(-1)) ?? -1;
      return enabledIndices[(current + step + enabledIndices.length) % enabledIndices.length];
    });
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHighlightedIndex(-1);
      setMenuStyle((prev) => ({ ...prev, visibility: "hidden" }));
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = query.trim()
      ? -1
      : visible.findIndex((option) => option.value === value && !option.disabled);
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : (enabledIndices[0] ?? -1));
  }, [open, query, visible, enabledIndices, value]);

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
    const triggerElement = triggerRef.current;
    if (!open || !triggerElement) return;
    const place = () => {
      const menu = menuRef.current;
      const trigger = triggerElement.getBoundingClientRect();
      const gap = 6;
      const searchChrome = showSearch ? 52 : 0;
      const estimatedHeight = Math.min(
        Math.max(visible.length, 1) * OPTION_HEIGHT + searchChrome + 16,
        MENU_MAX_HEIGHT,
      );
      const measured = menu ? menu.scrollHeight : 0;
      const desiredHeight = Math.min(
        measured > 0 ? Math.max(measured, estimatedHeight) : estimatedHeight,
        MENU_MAX_HEIGHT,
      );
      const spaceBelow = Math.max(0, window.innerHeight - trigger.bottom - gap - 12);
      const spaceAbove = Math.max(0, trigger.top - gap - 12);
      const shouldOpenAbove = spaceBelow < Math.min(desiredHeight, 200) && spaceAbove > spaceBelow;
      const availableSpace = shouldOpenAbove ? spaceAbove : spaceBelow;
      const maxHeight = Math.max(120, Math.min(MENU_MAX_HEIGHT, availableSpace));
      const viewportWidth = document.documentElement.clientWidth;
      const width = Math.min(Math.max(trigger.width, menuMinWidth), viewportWidth);
      const left = Math.min(Math.max(0, trigger.left), viewportWidth - width);
      const top = shouldOpenAbove ? "auto" : trigger.bottom + gap;
      const bottom = shouldOpenAbove ? window.innerHeight - trigger.top + gap : "auto";

      setOpenAbove(shouldOpenAbove);
      setMenuStyle((prev) => {
        if (
          prev.top === top &&
          prev.bottom === bottom &&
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
          bottom,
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
    const resizeObserver = new ResizeObserver(place);
    resizeObserver.observe(triggerElement);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, visible.length, query, showSearch, menuMinWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    if (showSearch) {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [open, showSearch]);

  useLayoutEffect(() => {
    if (!open || highlightedIndex < 0) return;
    const list = listRef.current;
    if (!list) return;
    const target = list.querySelector<HTMLButtonElement>(
      `button[data-index="${highlightedIndex}"]`,
    );
    if (!target) return;
    const top = target.offsetTop;
    const bottom = top + target.offsetHeight;
    if (top < list.scrollTop) {
      list.scrollTop = top;
    } else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [open, highlightedIndex, query]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      }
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
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveHighlight(1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveHighlight(-1);
        return;
      }
      if (event.key === "Home") {
        event.preventDefault();
        setHighlightedIndex(enabledIndices[0] ?? -1);
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        setHighlightedIndex(enabledIndices.at(-1) ?? -1);
        return;
      }
      if (event.key === "Enter") {
        const current = highlightedIndex >= 0 ? visible[highlightedIndex] : undefined;
        if (current && !current.disabled) {
          event.preventDefault();
          onChange(current.value);
          closeMenu(true);
        }
        return;
      }
      if (event.key === "Tab") {
        setOpen(false);
        return;
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const char = event.key.toLowerCase();
        const matches = visible
          .map((opt, idx) => ({ opt, idx }))
          .filter(
            ({ opt }) => !opt.disabled && opt.value && opt.label.toLowerCase().startsWith(char),
          );
        if (matches.length > 0) {
          const activePos = matches.findIndex(({ idx }) => idx === highlightedIndex);
          const next = matches[(activePos + 1) % matches.length];
          if (next) {
            setHighlightedIndex(next.idx);
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, showSearch, visible, enabledIndices, highlightedIndex, onChange]);

  const pick = (next: string) => {
    onChange(next);
    closeMenu(true);
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveHighlight(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveHighlight(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setHighlightedIndex(enabledIndices[0] ?? -1);
    } else if (event.key === "End") {
      event.preventDefault();
      setHighlightedIndex(enabledIndices.at(-1) ?? -1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = visible[highlightedIndex] ?? visible[enabledIndices[0]];
      if (chosen && !chosen.disabled) {
        pick(chosen.value);
      }
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      }
      return;
    }

    if (!open && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const char = event.key.toLowerCase();
      if (typeaheadTimerRef.current) window.clearTimeout(typeaheadTimerRef.current);
      typeaheadTimerRef.current = window.setTimeout(() => {
        typeaheadBufferRef.current = "";
      }, 700);

      const prevBuffer = typeaheadBufferRef.current;
      const nextBuffer = prevBuffer + char;
      typeaheadBufferRef.current = nextBuffer;

      // When the same single character is pressed repeatedly, cycle through matching options
      if (prevBuffer.length === 1 && prevBuffer === char) {
        typeaheadBufferRef.current = char;
        const matches = options.filter(
          (opt) => !opt.disabled && opt.value && opt.label.toLowerCase().startsWith(char),
        );
        if (matches.length > 0) {
          const currentIndex = matches.findIndex((opt) => opt.value === value);
          const nextIndex = (currentIndex + 1) % matches.length;
          onChange(matches[nextIndex]!.value);
          return;
        }
      }

      let match = options.find(
        (opt) => !opt.disabled && opt.value && opt.label.toLowerCase().startsWith(nextBuffer),
      );

      if (!match && nextBuffer.length > 1) {
        match = options.find(
          (opt) => !opt.disabled && opt.value && opt.label.toLowerCase().startsWith(char),
        );
        typeaheadBufferRef.current = char;
      }

      if (match) {
        onChange(match.value);
      }
    }
  };

  const searchAriaLabel = ariaLabel ? `Search ${ariaLabel}` : "Search options";
  const invalid = Boolean(required && !disabled && !value && validationMessage);
  const errorId = `${fieldId}-error`;
  const activeOptionId =
    open && highlightedIndex >= 0 && visible[highlightedIndex]
      ? `${fieldId}-opt-${highlightedIndex}`
      : undefined;

  return (
    <div
      className={[
        "custom-select",
        open ? "is-open" : "",
        openAbove ? "is-open-above" : "",
        compact ? "is-compact" : "",
        invalid ? "is-invalid" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      ref={rootRef}
    >
      <button
        ref={triggerRef}
        type="button"
        id={fieldId}
        className="custom-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={!showSearch ? activeOptionId : undefined}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? errorId : undefined}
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
          {displayLabel ?? (selected?.label || placeholder)}
        </span>
        <span className="custom-select-chevron" aria-hidden>
          <ChevronDown size={16} strokeWidth={2.2} />
        </span>
      </button>
      {(required || name) && (
        <input
          className="sr-only"
          id={`${fieldId}-value`}
          name={name}
          value={value}
          required={required}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden
          onChange={() => undefined}
          onInvalid={(event) => {
            event.preventDefault();
            const input = event.currentTarget;
            setValidationMessage(input.validationMessage);
            if (
              input.form?.querySelector("input:invalid, select:invalid, textarea:invalid") === input
            ) {
              triggerRef.current?.focus();
            }
          }}
        />
      )}
      {invalid && (
        <span id={errorId} className="custom-select-error" role="alert">
          {validationMessage}
        </span>
      )}
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className={[
                "custom-select-menu",
                "is-portaled",
                openAbove ? "is-open-above" : "",
                className && !/\s/.test(className.trim()) ? `${className.trim()}-menu` : "",
                menuClassName,
              ]
                .filter(Boolean)
                .join(" ")}
              style={menuStyle}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {showSearch ? (
                <div className="custom-select-search-wrap">
                  <Search size={15} className="custom-select-search-icon" aria-hidden />
                  <input
                    ref={searchInputRef}
                    className="custom-select-search"
                    type="search"
                    value={query}
                    placeholder="Search"
                    aria-label={searchAriaLabel}
                    aria-controls={listId}
                    aria-activedescendant={activeOptionId}
                    onChange={(event) => setQuery(event.target.value)}
                    onKeyDown={handleSearchKeyDown}
                    onMouseDown={(event) => event.stopPropagation()}
                  />
                </div>
              ) : null}
              <ul
                ref={listRef}
                className="custom-select-list"
                role="listbox"
                id={listId}
                aria-labelledby={fieldId}
              >
                {visible.length ? (
                  visible.map((option, index) => {
                    const isSelected = option.value === value;
                    const isHighlighted = index === highlightedIndex;
                    return (
                      <li key={option.value || `empty-${index}`}>
                        <button
                          id={`${fieldId}-opt-${index}`}
                          type="button"
                          role="option"
                          tabIndex={-1}
                          data-index={index}
                          data-value={option.value}
                          aria-selected={isSelected}
                          aria-disabled={option.disabled || undefined}
                          disabled={option.disabled}
                          className={[
                            isSelected ? "is-on" : "",
                            isHighlighted ? "is-highlighted" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onMouseEnter={() => {
                            if (!option.disabled) setHighlightedIndex(index);
                          }}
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
                    );
                  })
                ) : (
                  <li className="custom-select-empty" role="presentation">
                    {options.length === 0 ? "No options available" : "No matches found"}
                  </li>
                )}
              </ul>
            </div>,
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
