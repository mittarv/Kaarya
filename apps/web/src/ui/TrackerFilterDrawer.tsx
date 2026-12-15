import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SlidersHorizontal, X } from "lucide-react";
import Button from "./Button";
import { useModalLayer } from "./modal-layer";

/**
 * A "Filters" button that opens the tracker filters in a side drawer.
 * Fields apply as they change, so the table behind the drawer is always current.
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    drawerRef.current
      ?.querySelector<HTMLElement>("input, button:not(.tracker-filter-close)")
      ?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopLayer()) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isTopLayer]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`tracker-filter-trigger${activeCount ? " is-active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={15} aria-hidden />
        Filters
        {activeCount ? (
          <span className="tracker-filter-count" aria-label={`${activeCount} active`}>
            {activeCount}
          </span>
        ) : null}
      </button>
      {open
        ? createPortal(
            <div className="la-drawer-overlay" onClick={close}>
              <div
                ref={drawerRef}
                className="la-drawer tracker-filter-drawer"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                onClick={(event) => event.stopPropagation()}
              >
                <header className="la-drawer-head">
                  <h2 id={titleId}>Filters</h2>
                  <button
                    type="button"
                    className="tracker-filter-close"
                    aria-label="Close filters"
                    onClick={close}
                  >
                    <X size={18} aria-hidden />
                  </button>
                </header>
                <div className="la-drawer-body tracker-filter-body">{children}</div>
                <footer className="la-drawer-actions">
                  <Button type="button" variant="ghost" onClick={onReset} disabled={!activeCount}>
                    Reset
                  </Button>
                  <Button type="button" onClick={close}>
                    Show results
                  </Button>
                </footer>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** A labelled slot for a control inside the filter drawer. */
export function TrackerFilterField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tracker-filter-field">
      <span className="tracker-filter-label">{label}</span>
      {children}
    </div>
  );
}
