import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { IconChevronDown, IconSearch } from "../modules/admin/icons";

const MENU_MAX_HEIGHT = 320;

export type SearchableSelectOption = { value: string; label: string };

type Props = {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  itemLabel?: string;
  disabled?: boolean;
  id?: string;
  variant?: "search" | "dropdown";
  placement?: "auto" | "bottom";
  minPanelWidth?: number;
  showOptionValue?: boolean;
  searchable?: boolean;
  "aria-describedby"?: string;
};

export default function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "Select",
  searchPlaceholder = "Search",
  emptyMessage = "No matches",
  itemLabel = "options",
  disabled = false,
  id,
  variant = "search",
  placement = "auto",
  minPanelWidth = 0,
  showOptionValue = true,
  searchable = true,
  "aria-describedby": descriptionId,
}: Props) {
  const generatedId = useId();
  const fieldId = id || generatedId;
  const isDropdown = variant === "dropdown" || !searchable;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null);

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
    if (!open) {
      setHighlightedIndex(-1);
      return;
    }
    if (query.trim()) {
      setHighlightedIndex(visible.length > 0 ? 0 : -1);
    } else {
      const selectedIdx = visible.findIndex((option) => option.value === value);
      setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : visible.length > 0 ? 0 : -1);
    }
  }, [open, query, visible, value]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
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
    const control = rootRef.current?.querySelector(".searchable-select-control");
    if (!control) return;
    const place = () => {
      const rect = control.getBoundingClientRect();
      const gap = 6;
      const viewportHeight = window.innerHeight;
      const margin = 12;
      const belowTop = Math.min(viewportHeight - margin, Math.max(margin, rect.bottom + gap));
      const aboveBottom = Math.min(
        viewportHeight - margin,
        Math.max(margin, viewportHeight - rect.top + gap),
      );
      const spaceBelow = Math.max(0, viewportHeight - margin - belowTop);
      const spaceAbove = Math.max(0, viewportHeight - margin - aboveBottom);
      const openAbove =
        spaceBelow < (placement === "bottom" ? 120 : 180) && spaceAbove > spaceBelow;
      const availableSpace = openAbove ? spaceAbove : spaceBelow;
      const maxHeight = Math.min(MENU_MAX_HEIGHT, availableSpace);
      const viewportWidth = document.documentElement.clientWidth;
      const width = Math.min(Math.max(rect.width, minPanelWidth), viewportWidth);
      const left = Math.min(Math.max(0, rect.left), viewportWidth - width);
      setPanelStyle({
        position: "fixed",
        top: openAbove ? "auto" : belowTop,
        bottom: openAbove ? aboveBottom : "auto",
        left,
        width,
        maxHeight,
        right: "auto",
        zIndex: 10100,
      });
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && panelRef.current?.contains(target)) return;
      place();
    };
    place();
    const resizeObserver = new ResizeObserver(place);
    resizeObserver.observe(control);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, visible.length, placement, minPanelWidth]);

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
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [open, highlightedIndex, query]);

  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLButtonElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      setQuery("");
      inputRef.current?.blur();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (visible.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % visible.length);
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (visible.length > 0) {
        setHighlightedIndex((prev) => (prev <= 0 ? visible.length - 1 : prev - 1));
      }
      return;
    }
    if (event.key === "Home" && open) {
      event.preventDefault();
      if (visible.length > 0) setHighlightedIndex(0);
      return;
    }
    if (event.key === "End" && open) {
      event.preventDefault();
      if (visible.length > 0) setHighlightedIndex(visible.length - 1);
      return;
    }
    if (open && (event.key === "Enter" || (!searchable && event.key === " "))) {
      event.preventDefault();
      const chosen = (highlightedIndex >= 0 ? visible[highlightedIndex] : undefined) || visible[0];
      if (chosen) {
        pick(chosen.value);
      }
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      setQuery("");
    }
  };

  const inputValue = open ? query : (selected?.label ?? "");
  const activeOptionId =
    open && highlightedIndex >= 0 && visible[highlightedIndex]
      ? `${fieldId}-opt-${highlightedIndex}`
      : undefined;

  const triggerProps = {
    id: fieldId,
    role: "combobox" as const,
    "aria-expanded": open,
    "aria-controls": listId,
    "aria-activedescendant": activeOptionId,
    "aria-describedby": descriptionId,
    disabled,
    onKeyDown: handleKeyDown,
  };

  return (
    <div
      className={`searchable-select searchable-select-combobox${isDropdown ? " is-dropdown" : ""}${searchable ? "" : " is-selection-only"}${open ? " is-open" : ""}${disabled ? " is-disabled" : ""}`}
      ref={rootRef}
    >
      <div className="searchable-select-control">
        {isDropdown ? (
          <IconChevronDown
            className="searchable-select-dropdown-chevron"
            width={16}
            height={16}
            aria-hidden
          />
        ) : (
          <IconSearch className="searchable-select-leading" aria-hidden />
        )}
        {searchable ? (
          <input
            {...triggerProps}
            ref={inputRef}
            type="text"
            autoComplete="off"
            spellCheck={false}
            aria-autocomplete="list"
            placeholder={open ? searchPlaceholder : placeholder}
            value={inputValue}
            onClick={() => setOpen(true)}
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
        ) : (
          <button
            {...triggerProps}
            type="button"
            className="searchable-select-trigger"
            aria-haspopup="listbox"
            onClick={() => setOpen((wasOpen) => !wasOpen)}
          >
            {selected?.label ?? placeholder}
          </button>
        )}
        {searchable && variant === "search" && selected && !open && value ? (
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

      {open && !disabled && panelStyle
        ? createPortal(
            <div
              ref={panelRef}
              className="searchable-select-panel is-portaled"
              id={listId}
              role="listbox"
              aria-labelledby={fieldId}
              style={panelStyle}
              onMouseDown={(event) => event.stopPropagation()}
            >
              {searchable &&
                (query.trim() ? (
                  <p className="searchable-select-meta">
                    {visible.length ? `${visible.length} ${itemLabel}` : emptyMessage}
                  </p>
                ) : (
                  <p className="searchable-select-meta">
                    <span>Type to filter</span>
                    <span>
                      {options.length} {itemLabel}
                    </span>
                  </p>
                ))}
              <ul ref={listRef}>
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
                          aria-selected={isSelected}
                          className={[
                            isSelected ? "is-on" : "",
                            isHighlighted ? "is-highlighted" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onMouseEnter={() => setHighlightedIndex(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => pick(option.value)}
                        >
                          <span>{option.label}</span>
                          {showOptionValue && option.value ? (
                            <small title={option.value}>{option.value}</small>
                          ) : null}
                        </button>
                      </li>
                    );
                  })
                ) : (
                  <li className="searchable-select-empty">{emptyMessage}</li>
                )}
              </ul>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
