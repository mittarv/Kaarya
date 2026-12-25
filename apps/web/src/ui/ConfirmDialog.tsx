import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Trash2, X } from "lucide-react";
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
  icon?: ReactNode;
  confirmIcon?: ReactNode;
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
  icon,
  confirmIcon,
  onConfirm,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmingRef = useRef(false);
  const wasBusyRef = useRef(false);
  const isTopLayer = useModalLayer(open);

  const isDelete = danger && /delete|remove|destroy/i.test(`${confirmLabel} ${title}`);
  const resolvedConfirmIcon =
    confirmIcon !== undefined ? (
      confirmIcon
    ) : isDelete && !busy ? (
      <Trash2 size={14} aria-hidden />
    ) : null;

  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;

  useEffect(() => {
    if (!open) {
      confirmingRef.current = false;
      wasBusyRef.current = false;
      return;
    }
    const dialog = dialogRef.current;
    const focusTarget =
      dialog?.querySelector<HTMLElement>(
        "[autofocus], textarea:not([disabled]), input:not([disabled]), select:not([disabled]), button:not([disabled]):not(.confirm-dialog-close):not([data-skip-autofocus]), [href]",
      ) ?? dialog;
    focusTarget?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current && !confirmingRef.current && isTopLayer()) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isTopLayer]);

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

  const dialog = (
    <div
      className="guide-overlay confirm-dialog-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={[`guide-modal confirm-dialog${danger ? " is-danger" : ""}`, className]
          .filter(Boolean)
          .join(" ")}
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="confirm-dialog-body">
          <div className="confirm-dialog-icon-wrapper">
            <div className={`confirm-dialog-icon ${danger ? "is-danger" : "is-info"}`}>
              {icon ??
                (danger && isDelete ? (
                  <Trash2 size={20} aria-hidden />
                ) : (
                  <AlertCircle size={20} aria-hidden />
                ))}
            </div>
          </div>

          <div className="confirm-dialog-content">
            <div className="confirm-dialog-title-row">
              <h2 id="confirm-dialog-title" className="confirm-dialog-title">
                {title}
              </h2>
              <button
                type="button"
                className="guide-modal-close confirm-dialog-close"
                aria-label="Close"
                disabled={busy}
                onClick={handleClose}
              >
                <X size={15} />
              </button>
            </div>
            {description ? <div className="confirm-dialog-desc">{description}</div> : null}
          </div>
        </div>

        <div className="confirm-dialog-actions">
          <Button
            type="button"
            variant="ghost"
            className="confirm-dialog-cancel-btn"
            disabled={busy}
            onClick={handleClose}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className={`confirm-dialog-confirm-btn ${danger ? "btn-danger" : ""}`}
            disabled={busy || confirmDisabled}
            onClick={handleConfirm}
          >
            {resolvedConfirmIcon}
            <span>{busy ? "Working…" : confirmLabel}</span>
          </Button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog;
}
