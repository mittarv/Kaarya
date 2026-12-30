import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import Button from "./Button";
import { useModalLayer } from "./modal-layer";

type Props = {
  open: boolean;
  title: string;
  description?: string;
  busy?: boolean;
  submitLabel?: string;
  submitDanger?: boolean;
  submitDisabled?: boolean;
  className?: string;
  /** Badge shown to the left of the title. */
  icon?: React.ReactNode;
  /** Extra control rendered beside the title, such as a hint. */
  titleAside?: React.ReactNode;
  /** Optional actions placed between Cancel and the primary submit action. */
  footerActions?: React.ReactNode;
  /** Slide in from the right, matching the apply-leave panel. */
  drawer?: boolean;
  /** Hide secondary or header close controls when the primary action is the only close control. */
  hideCancel?: boolean;
  hideCloseButton?: boolean;
  /** Hide the footer submit button when the form supplies its own action. */
  hideSubmit?: boolean;
  /** Extra action buttons rendered beside the submit action. */
  extraActions?: React.ReactNode;
  /** Hide the default primary action when the footer provides its own controls. */
  hideSubmitButton?: boolean;
  /** Stay fixed in the viewport with no inner scrollbar. */
  pinned?: boolean;
  /** Render outside a scrolling page so a tall dialog can use the viewport. */
  portal?: boolean;
  /** Name of the current step. Each new step opens scrolled to its top. */
  step?: string;
  onClose: () => void;
  onSubmit: () => void | Promise<void>;
  children: React.ReactNode;
};

export default function FormModal({
  open,
  title,
  description,
  busy = false,
  submitLabel = "Save",
  submitDanger = false,
  submitDisabled = false,
  className,
  icon,
  titleAside,
  footerActions,
  drawer = false,
  hideCancel = false,
  hideCloseButton = false,
  hideSubmit = false,
  extraActions,
  hideSubmitButton = false,
  pinned = false,
  portal = false,
  step,
  onClose,
  onSubmit,
  children,
}: Props) {
  const titleId = useId();
  const isTopLayer = useModalLayer(open);
  const submitLock = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [step]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy && isTopLayer()) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose, isTopLayer]);

  useEffect(() => {
    if (!open || (!pinned && !portal)) {
      return;
    }
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, pinned, portal]);

  if (!open) {
    return null;
  }

  const dialog = (
    <div
      className={`guide-overlay${drawer ? " is-drawer" : ""}${pinned ? " is-pinned" : ""}`}
      role="presentation"
    >
      <form
        className={`guide-modal policy-form-modal${className ? ` ${className}` : ""}${drawer ? " is-drawer" : ""}${pinned ? " is-pinned" : ""}${busy ? " is-busy" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || busy || event.repeat) {
            return;
          }
          const target = event.target;
          if (!(target instanceof HTMLInputElement)) return;
          const textLike = new Set([
            "text",
            "search",
            "url",
            "tel",
            "email",
            "password",
            "number",
            "date",
            "time",
            "datetime-local",
            "month",
            "week",
          ]);
          if (!textLike.has(target.type)) return;
          event.preventDefault();
          const form = event.currentTarget;
          if (!form.reportValidity()) {
            form.querySelector<HTMLElement>(":invalid")?.scrollIntoView({ block: "center" });
            return;
          }
          form.requestSubmit();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (submitLock.current || busy || submitDisabled) return;
          submitLock.current = true;
          void Promise.resolve(onSubmit()).finally(() => {
            submitLock.current = false;
          });
        }}
      >
        <div className="guide-modal-head">
          <div style={{ display: "flex", alignItems: "flex-start", gap: "0.75rem", minWidth: 0 }}>
            {icon ? <div className="guide-modal-icon-badge">{icon}</div> : null}
            <div style={{ minWidth: 0 }}>
              <h2 id={titleId}>
                {title}
                {titleAside}
              </h2>
              {description ? <p className="hint">{description}</p> : null}
            </div>
          </div>
          {hideCloseButton ? null : (
            <button
              type="button"
              className="guide-modal-close"
              aria-label="Close"
              disabled={busy}
              onClick={onClose}
            >
              <X size={16} />
            </button>
          )}
        </div>
        <div className="policy-form-scroll" ref={scroller}>
          <fieldset className="policy-form-fields" disabled={busy}>
            {children}
          </fieldset>
        </div>
        <div className="form-save-actions">
          {hideCancel ? null : submitDanger ? (
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
          ) : (
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
          )}
          {footerActions}
          {extraActions}
          {hideSubmit || hideSubmitButton ? null : submitDanger ? (
            <button
              type="submit"
              className={`btn-secondary is-danger${busy ? " is-busy" : ""}`}
              disabled={busy || submitDisabled}
            >
              {submitLabel}
            </button>
          ) : (
            <Button type="submit" disabled={busy || submitDisabled}>
              {busy ? "Saving…" : submitLabel}
            </Button>
          )}
        </div>
      </form>
    </div>
  );

  if (pinned || portal) {
    return createPortal(dialog, document.body);
  }

  return dialog;
}
