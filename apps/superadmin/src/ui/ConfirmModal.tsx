import { useRef, type ReactNode } from "react";
import AdminModal from "./AdminModal";
import Button from "./Button";

type Props = {
  title: string;
  description?: ReactNode;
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
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  busy = false,
  danger = false,
  onConfirm,
  onClose,
  children,
}: Props) {
  const confirmingRef = useRef(false);

  const handleConfirm = async () => {
    if (busy || confirmingRef.current) {
      return;
    }
    confirmingRef.current = true;
    try {
      await onConfirm();
    } finally {
      confirmingRef.current = false;
    }
  };

  return (
    <AdminModal
      title={title}
      onClose={() => {
        if (!busy && !confirmingRef.current) {
          onClose();
        }
      }}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (!confirmingRef.current) {
                onClose();
              }
            }}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className={danger ? "admin-btn-danger" : "admin-btn-primary"}
            disabled={busy}
            onClick={() => void handleConfirm()}
          >
            {busy ? "Working…" : confirmLabel}
          </Button>
        </>
      }
    >
      {description ? <p className="admin-confirm-copy">{description}</p> : null}
      {children}
    </AdminModal>
  );
}
