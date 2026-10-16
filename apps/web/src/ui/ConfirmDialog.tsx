import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import Button from "./Button";
import { useModalLayer } from "./modal-layer";

type Props = {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  className?: string;
  /** Keeps the confirm button off until the dialog's own fields are filled in. */
  confirmDisabled?: boolean;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
};

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  className,
  confirmDisabled = false,
  danger = false,
  onConfirm,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmingRef = useRef(false);
  const wasBusyRef = useRef(false);
  const isTopLayer = useModalLayer(open);

  useEffect(() => {
    if (!open) {
      confirmingRef.current = false;
      wasBusyRef.current = false;
      return;
    }
    const dialog = dialogRef.current;
    const focusTarget =
      dialog?.querySelector<HTMLElement>(
        "button:not([disabled]), [href], input, select, textarea",
      ) ?? dialog;
    focusTarget?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy && !confirmingRef.current && isTopLayer()) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose, isTopLayer]);

  // Call sites use `onConfirm={() => void work()}`, so we cannot await the real
  // request. Keep the guard until close, or until busy has been handed off and
  // cleared again (failed request / retry).
  useEffect(() => {
    if (!open) {
      return;
    }
    if (busy) {
      wasBusyRef.current = true;
      return;
    }
    if (wasBusyRef.current) {
      confirmingRef.current = false;
      wasBusyRef.current = false;
    }
  }, [open, busy]);

  if (!open) {
    return null;
  }

  const handleConfirm = () => {
    if (busy || confirmDisabled || confirmingRef.current) {
      return;
    }
    confirmingRef.current = true;
    void onConfirm();
  };

  const handleClose = () => {
    if (busy || confirmingRef.current) {
      return;
    }
    onClose();
  };

  return (
    <div className="guide-overlay" role="presentation">
      <div
        ref={dialogRef}
        className={["guide-modal confirm-dialog", className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        tabIndex={-1}
      >
        <div className="guide-modal-head">
          <div>
            <h2 id="confirm-dialog-title">{title}</h2>
            {description ? (
              typeof description === "string" ? (
                <p className="hint">{description}</p>
              ) : (
                <div className="hint">{description}</div>
              )
            ) : null}
          </div>
          <button
            type="button"
            className="guide-modal-close"
            aria-label="Close"
            disabled={busy}
            onClick={handleClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className="form-save-actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={handleClose}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className={danger ? "btn-danger" : undefined}
            disabled={busy || confirmDisabled}
            onClick={handleConfirm}
          >
            {busy ? "Working…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
