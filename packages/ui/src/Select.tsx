import React, {
  useEffect,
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

export type SelectHighlightSource = "keyboard" | "pointer" | "reset";

export const shouldScrollSelectHighlight = (source: SelectHighlightSource) => source !== "pointer";

export const computeSelectScrollTop = (
  scrollTop: number,
  clientHeight: number,
  targetTop: number,
  targetHeight: number,
) => {
  const bottom = targetTop + targetHeight;
  if (targetTop < scrollTop) return targetTop;
  if (bottom > scrollTop + clientHeight) return bottom - clientHeight;
  return scrollTop;
};

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  statusTone?: "success";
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
  searchPlaceholder?: string;
  emptyMessage?: string;
  /** Put the searchable input in the trigger instead of adding a second search field to the menu. */
  searchInTrigger?: boolean;
  compact?: boolean;
  /** Keep the menu the same width and left edge as the trigger. */
  matchTrigger?: boolean;
  /** Constrain a portaled menu to the bounds of a containing dialog or panel. */
  boundarySelector?: string;
  leadingIcon?: ReactNode;
  displayLabel?: string;
  menuMinWidth?: number;
  menuClassName?: string;
  /** Render a custom label in the trigger and each option; omitted for standard text labels. */
  renderLabel?: (option: SelectOption) => ReactNode;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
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
  searchPlaceholder = "Search",
  emptyMessage,
  searchInTrigger = false,
  compact = false,
  matchTrigger = false,
  boundarySelector,
  leadingIcon,
  displayLabel,
  menuMinWidth = 0,
  menuClassName,
  renderLabel,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": descriptionId,
  name,
  className,
}: Props) {
  const generatedId = React.useId();
  const fieldId = id || generatedId;
  const listId = `${fieldId}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerSearchRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const suppressSearchOpenOnFocusRef = useRef(false);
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

  const hasSearchInput = searchable || options.length > SEARCH_THRESHOLD;
  const showSearch = !searchInTrigger && hasSearchInput;
  const keyboardSearch = searchInTrigger || showSearch;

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
  const highlightSourceRef = useRef<SelectHighlightSource>("reset");
  const latestOptionsRef = useRef({ visible, enabledIndices, value });
  latestOptionsRef.current = { visible, enabledIndices, value };

  const updateHighlight = (
    next: number | ((previous: number) => number),
    source: SelectHighlightSource,
  ) => {
    highlightSourceRef.current = source;
    setHighlightedIndex(next);
  };

  const moveHighlight = (step: 1 | -1) => {
    updateHighlight((previous) => {
      const current = enabledIndices.indexOf(previous);
      if (current < 0) return (step === 1 ? enabledIndices[0] : enabledIndices.at(-1)) ?? -1;
      return enabledIndices[(current + step + enabledIndices.length) % enabledIndices.length];
    }, "keyboard");
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      const focusTarget = searchInTrigger ? triggerSearchRef.current : triggerRef.current;
      if (searchInTrigger && focusTarget && document.activeElement !== focusTarget) {
        suppressSearchOpenOnFocusRef.current = true;
        requestAnimationFrame(() => {
          focusTarget.focus();
          requestAnimationFrame(() => {
            suppressSearchOpenOnFocusRef.current = false;
          });
        });
      } else {
        requestAnimationFrame(() => focusTarget?.focus());
      }
    }
  };

  useEffect(() => {
    if (!open) {
      setQuery("");
      highlightSourceRef.current = "reset";
      setHighlightedIndex(-1);
      setMenuStyle((prev) => ({ ...prev, visibility: "hidden" }));
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const {
      visible: currentVisible,
      enabledIndices: currentEnabled,
      value: currentValue,
    } = latestOptionsRef.current;
    const selectedIdx = query.trim()
      ? -1
      : currentVisible.findIndex((option) => option.value === currentValue && !option.disabled);
    updateHighlight(selectedIdx >= 0 ? selectedIdx : (currentEnabled[0] ?? -1), "reset");
  }, [open, query]);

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
      const boundary = boundarySelector
        ? document.querySelector<HTMLElement>(boundarySelector)?.getBoundingClientRect()
        : undefined;
      const boundaryTop = Math.max(12, boundary?.top ?? 12);
      const boundaryBottom = Math.min(
        window.innerHeight - 12,
        boundary?.bottom ?? window.innerHeight - 12,
      );
      const spaceBelow = Math.max(0, boundaryBottom - trigger.bottom - gap);
      const spaceAbove = Math.max(0, trigger.top - boundaryTop - gap);
      const shouldOpenAbove = spaceBelow < Math.min(desiredHeight, 200) && spaceAbove > spaceBelow;
      const availableSpace = shouldOpenAbove ? spaceAbove : spaceBelow;
      const maxHeight = boundary
        ? Math.min(MENU_MAX_HEIGHT, availableSpace)
        : Math.max(120, Math.min(MENU_MAX_HEIGHT, availableSpace));
      const viewportWidth = document.documentElement.clientWidth;
      const requestedWidth = boundary
        ? matchTrigger
          ? Math.max(trigger.width, 140)
          : Math.max(trigger.width, menuMinWidth || 220)
        : Math.max(trigger.width, menuMinWidth);
      const boundaryWidth = boundary
        ? Math.max(0, boundary.right - boundary.left - 16)
        : viewportWidth;
      const width = Math.min(requestedWidth, Math.max(0, boundaryWidth));
      const leftLimit = boundary ? boundary.left + 8 : 0;
      const rightLimit = boundary ? boundary.right - width - 8 : viewportWidth - width;
      const left = Math.min(Math.max(leftLimit, trigger.left), Math.max(leftLimit, rightLimit));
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
  }, [open, visible.length, query, matchTrigger, showSearch, boundarySelector, menuMinWidth]);

  useLayoutEffect(() => {
    if (open && showSearch && menuStyle.visibility === "visible") {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [open, showSearch, menuStyle.visibility]);

  useLayoutEffect(() => {
    if (!open || highlightedIndex < 0) return;
    if (!shouldScrollSelectHighlight(highlightSourceRef.current)) return;
    const list = listRef.current;
    if (!list) return;
    const target = list.querySelector<HTMLButtonElement>(
      `button[data-index="${highlightedIndex}"]`,
    );
    if (!target) return;
    const listRect = list.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetTop = list.scrollTop + (targetRect.top - listRect.top);
    const nextScrollTop = computeSelectScrollTop(
      list.scrollTop,
      list.clientHeight,
      targetTop,
      targetRect.height,
    );
    if (nextScrollTop !== list.scrollTop) {
      list.scrollTop = nextScrollTop;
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
        // Dismiss the menu before Escape can reach a containing dialog.
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || keyboardSearch) return;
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
        updateHighlight(enabledIndices[0] ?? -1, "keyboard");
        return;
      }
      if (event.key === "End") {
        event.preventDefault();
        updateHighlight(enabledIndices.at(-1) ?? -1, "keyboard");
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
            updateHighlight(next.idx, "keyboard");
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, keyboardSearch, showSearch, visible, enabledIndices, highlightedIndex, onChange]);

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
      updateHighlight(enabledIndices[0] ?? -1, "keyboard");
    } else if (event.key === "End") {
      event.preventDefault();
      updateHighlight(enabledIndices.at(-1) ?? -1, "keyboard");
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

  const handleTriggerSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setQuery("");
        setOpen(true);
      } else if (visible.length > 0) {
        updateHighlight(
          (prev) =>
            event.key === "ArrowDown"
              ? (prev + 1) % visible.length
              : prev <= 0
                ? visible.length - 1
                : prev - 1,
          "keyboard",
        );
      }
    } else if (event.key === "Enter") {
      if (!open) {
        event.preventDefault();
        setQuery("");
        setOpen(true);
        return;
      }
      event.preventDefault();
      const chosen =
        (highlightedIndex >= 0 ? visible[highlightedIndex] : undefined) ||
        visible.find((option) => Boolean(option.value)) ||
        visible[0];
      if (chosen) pick(chosen.value);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab" && open) {
      setOpen(false);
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
      {searchInTrigger ? (
        <div
          className={`custom-select-trigger is-searchable-trigger${open ? " is-trigger-search-open" : ""}`}
        >
          {leadingIcon ? (
            <span className="custom-select-leading" aria-hidden>
              {leadingIcon}
            </span>
          ) : (
            <Search className="custom-select-trigger-search-icon" size={16} aria-hidden />
          )}
          <input
            ref={triggerSearchRef}
            type="text"
            id={fieldId}
            className="custom-select-trigger-search"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={activeOptionId}
            aria-label={ariaLabel || placeholder}
            aria-autocomplete="list"
            aria-invalid={invalid || undefined}
            aria-describedby={
              invalid ? [descriptionId, errorId].filter(Boolean).join(" ") : descriptionId
            }
            autoComplete="off"
            disabled={disabled}
            value={open ? query : (selected?.label ?? "")}
            placeholder={placeholder}
            onFocus={() => {
              if (suppressSearchOpenOnFocusRef.current) {
                suppressSearchOpenOnFocusRef.current = false;
                return;
              }
              if (!open) {
                setQuery("");
                setOpen(true);
              }
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              if (!open) setOpen(true);
            }}
            onKeyDown={handleTriggerSearchKeyDown}
          />
          <button
            type="button"
            className="custom-select-trigger-toggle"
            aria-label={open ? "Close colleague list" : "Open colleague list"}
            aria-haspopup="listbox"
            aria-expanded={open}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (disabled) return;
              if (open) {
                closeMenu();
              } else {
                setQuery("");
                setOpen(true);
                requestAnimationFrame(() => triggerSearchRef.current?.focus());
              }
            }}
          >
            <ChevronDown size={16} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      ) : (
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
          aria-describedby={
            invalid ? [descriptionId, errorId].filter(Boolean).join(" ") : descriptionId
          }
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
            {displayLabel ??
              (selected ? (renderLabel ? renderLabel(selected) : selected.label) : placeholder)}
          </span>
          <span className="custom-select-chevron" aria-hidden>
            <ChevronDown size={16} strokeWidth={2.2} />
          </span>
        </button>
      )}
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
                    placeholder={searchPlaceholder}
                    aria-label={searchAriaLabel}
                    aria-controls={listId}
                    aria-activedescendant={activeOptionId}
                    autoComplete="off"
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
                            if (!option.disabled && highlightedIndex !== index) {
                              updateHighlight(index, "pointer");
                            }
                          }}
                          onClick={() => pick(option.value)}
                        >
                          <span className="custom-select-option-content">
                            <span className="custom-select-option-label">
                              {renderLabel ? renderLabel(option) : option.label}
                            </span>
                            {option.description && !renderLabel ? (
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
                    {emptyMessage ??
                      (options.length === 0 ? "No options available" : "No matches found")}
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
