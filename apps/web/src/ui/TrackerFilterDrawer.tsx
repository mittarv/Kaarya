import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import Button from "./Button";
import { useModalLayer } from "./modal-layer";

/**
 * A "Filters" button that opens the tracker filters in a compact panel under it.
 * Fields apply as they change, so the table below is always current.
 */
export default function TrackerFilterDrawer({
  activeCount,
  onReset,
  children,
}: {
  activeCount: number;
  onReset: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const isTopLayer = useModalLayer(open);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    panelRef.current
      ?.querySelector<HTMLElement>("input, button:not(.tracker-filter-close)")
      ?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopLayer()) close();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Element;
      // Select menus are portaled to <body>; picking an option is still inside the panel.
      if (rootRef.current?.contains(target) || target.closest?.(".custom-select-menu")) return;
      close(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, isTopLayer]);

  return (
    <div ref={rootRef} className="tracker-filter">
      <button
        ref={triggerRef}
        type="button"
        className={`tracker-filter-trigger${activeCount ? " is-active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <SlidersHorizontal size={15} aria-hidden />
        Filters
        {activeCount ? (
          <span className="tracker-filter-count" aria-label={`${activeCount} active`}>
            {activeCount}
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={panelRef}
          className="tracker-filter-panel"
          role="dialog"
          aria-labelledby={titleId}
        >
          <header className="tracker-filter-head">
            <h2 id={titleId}>Filters</h2>
            <button
              type="button"
              className="tracker-filter-close"
              aria-label="Close filters"
              onClick={() => close()}
            >
              <X size={16} aria-hidden />
            </button>
          </header>
          <div className="tracker-filter-body">{children}</div>
          <footer className="tracker-filter-actions">
            <Button type="button" variant="ghost" onClick={onReset} disabled={!activeCount}>
              Reset
            </Button>
            <Button type="button" onClick={() => close()}>
              Done
            </Button>
          </footer>
        </div>
      ) : null}
    </div>
  );
}

/** A labelled slot for a control inside the filter panel. */
export function TrackerFilterField({
  label,
  wide = false,
  children,
}: {
  label: string;
  /** Spans both columns of the panel. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`tracker-filter-field${wide ? " is-wide" : ""}`}>
      <span className="tracker-filter-label">{label}</span>
      {children}
    </div>
  );
}
