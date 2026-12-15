import { useEffect, useRef, type ReactNode } from "react";
import AdminModal from "./AdminModal";
import Button from "./Button";

type Props = {
  title: string;
  description?: ReactNode;
  subtitle?: string;
  mark?: ReactNode;
  className?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
  children?: ReactNode;
};

export default function ConfirmModal({
  title,
  description,
  subtitle,
  mark,
  className,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  danger = false,
  onConfirm,
  onClose,
  children,
}: Props) {
  const confirmingRef = useRef(false);
  const wasBusyRef = useRef(false);

  useEffect(() => {
    return () => {
      confirmingRef.current = false;
      wasBusyRef.current = false;
    };
  }, []);

  // Call sites use `onConfirm={() => void work()}`, so we cannot await the real
  // request. Keep the guard until unmount, or until busy has been handed off and
  // cleared again (failed request / retry).
  useEffect(() => {
    if (busy) {
      wasBusyRef.current = true;
      return;
    }
    if (wasBusyRef.current) {
      confirmingRef.current = false;
      wasBusyRef.current = false;
    }
  }, [busy]);

  const handleConfirm = () => {
    if (busy || confirmingRef.current) {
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
    <AdminModal
      title={title}
      subtitle={subtitle}
      mark={mark}
      className={className}
      onClose={handleClose}
      footer={
        <>
          <Button type="button" variant="ghost" disabled={busy} onClick={handleClose}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className={danger ? "admin-btn-danger" : "admin-btn-primary"}
            disabled={busy}
            onClick={handleConfirm}
          >
            {busy ? "Working…" : confirmLabel}
          </Button>
        </>
      }
    >
      {description || children ? (
        <>
          {description ? <p className="admin-confirm-copy">{description}</p> : null}
          {children}
        </>
      ) : null}
    </AdminModal>
  );
}
