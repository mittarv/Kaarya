import { useEffect } from "react";
import { X } from "lucide-react";
import Button from "./Button";

type Props = {
  open: boolean;
  title: string;
  description?: string;
  busy?: boolean;
  submitLabel?: string;
  /** Slide in from the right, matching the apply-leave panel. */
  drawer?: boolean;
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
  drawer = false,
  onClose,
  onSubmit,
  children,
}: Props) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className={`guide-overlay${drawer ? " is-drawer" : ""}`} role="presentation">
      <form
        className={`guide-modal policy-form-modal${drawer ? " is-drawer" : ""}${busy ? " is-busy" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="form-modal-title"
        onSubmit={(event) => {
          event.preventDefault();
          void onSubmit();
        }}
      >
        <div className="guide-modal-head">
          <div>
            <h2 id="form-modal-title">{title}</h2>
            {description ? <p className="hint">{description}</p> : null}
          </div>
          <button
            type="button"
            className="guide-modal-close"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <fieldset className="policy-form-fields" disabled={busy}>
          {children}
        </fieldset>
        <div className="form-save-actions">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
