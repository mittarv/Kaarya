import { useEffect } from "react";
import { createPortal } from "react-dom";
import { IconX, IconDeleteDepartment } from "../admin/icons";
import type { HandbookPolicy } from "./PolicyViewDrawer";

export type PolicyDeleteModalProps = {
  isOpen: boolean;
  policy: HandbookPolicy | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
};

export default function PolicyDeleteModal({
  isOpen,
  policy,
  busy = false,
  onClose,
  onConfirm,
}: PolicyDeleteModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, busy, onClose]);

  if (!isOpen || !policy) return null;

  return createPortal(
    <div
      className="policy-delete-modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        className="policy-delete-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-delete-modal-title"
        aria-describedby="policy-delete-modal-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="policy-delete-modal-close"
          onClick={onClose}
          disabled={busy}
          aria-label="Close dialog"
        >
          <IconX width={16} height={16} aria-hidden="true" />
        </button>

        <div className="policy-delete-badge" aria-hidden="true">
          <IconDeleteDepartment width={33} height={36} />
        </div>

        <h3 id="policy-delete-modal-title" className="policy-delete-title">
          Delete Policy?
        </h3>

        <p id="policy-delete-modal-desc" className="policy-delete-desc">
          This will permanently delete “{policy.title}” and all its related data, including
          acknowledge records.
        </p>

        <p className="policy-delete-warning">This action can't be undone.</p>

        <div className="policy-delete-actions">
          <button
            type="button"
            className="policy-delete-btn-cancel"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="policy-delete-btn-delete"
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {busy ? "Deleting…" : "Delete Policy"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
