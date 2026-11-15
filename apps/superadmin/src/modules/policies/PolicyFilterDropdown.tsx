import { useEffect, useRef, useState, useId, type KeyboardEvent } from "react";
import { IconChevronDown } from "../admin/icons";

export type PolicyFilterOption = {
  value: string;
  label: string;
};

export type PolicyFilterDropdownProps = {
  id: string;
  label: string;
  value: string;
  options: PolicyFilterOption[];
  onChange: (value: string) => void;
  className?: string;
};

export default function PolicyFilterDropdown({
  id,
  label,
  value,
  options,
  onChange,
  className = "",
}: PolicyFilterDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const selectedOption = options.find((opt) => opt.value === value) || options[0];

  useEffect(() => {
    if (!isOpen) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (containerRef.current && !containerRef.current.contains(target)) {
        setIsOpen(false);
      }
    };

    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  const handleSelect = (optionValue: string) => {
    onChange(optionValue);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIsOpen(true);
      // Wait for DOM to render menu, then focus selected or first option
      setTimeout(() => {
        const selectedBtn = menuRef.current?.querySelector<HTMLButtonElement>(
          ".policies-filter-option.is-selected",
        );
        const firstBtn =
          menuRef.current?.querySelector<HTMLButtonElement>(".policies-filter-option");
        (selectedBtn || firstBtn)?.focus();
      }, 0);
    }
  };

  const handleMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(".policies-filter-option") || [],
    );
    if (!buttons.length) return;

    const currentIndex = buttons.findIndex((btn) => btn === document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIndex = currentIndex < buttons.length - 1 ? currentIndex + 1 : 0;
      buttons[nextIndex]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIndex = currentIndex > 0 ? currentIndex - 1 : buttons.length - 1;
      buttons[prevIndex]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      buttons[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setIsOpen(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`policies-filter-dropdown-wrap ${isOpen ? "is-open" : ""} ${className}`}
    >
      <button
        ref={triggerRef}
        type="button"
        id={id}
        className="policies-filter-trigger"
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={label}
      >
        <span className="policies-filter-trigger-label">
          {selectedOption ? selectedOption.label : label}
        </span>
        <IconChevronDown
          width={14}
          height={14}
          className={`policies-filter-chevron ${isOpen ? "is-open" : ""}`}
          aria-hidden
        />
      </button>

      {isOpen ? (
        <div
          ref={menuRef}
          id={menuId}
          className="policies-filter-menu"
          role="listbox"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
        >
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`policies-filter-option ${isSelected ? "is-selected" : ""}`}
                onClick={() => handleSelect(option.value)}
              >
                <span>{option.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
