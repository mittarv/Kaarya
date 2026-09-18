import type { ReactNode } from "react";
import AdminModal from "./AdminModal";
import Button from "./Button";

type Props = {
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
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
  return (
    <AdminModal
      title={title}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      footer={
        <>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            className={danger ? "admin-btn-danger" : "admin-btn-primary"}
            disabled={busy}
            onClick={onConfirm}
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
