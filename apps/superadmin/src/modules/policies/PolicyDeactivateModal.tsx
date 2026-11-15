import { useEffect } from "react";
import { createPortal } from "react-dom";
import { IconX, IconDeactivatePolicy, IconPower } from "../admin/icons";
import type { HandbookPolicy } from "./PolicyViewDrawer";

export type PolicyDeactivateModalProps = {
  isOpen: boolean;
  policy: HandbookPolicy | null;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
};

export default function PolicyDeactivateModal({
  isOpen,
  policy,
  busy = false,
  onClose,
  onConfirm,
}: PolicyDeactivateModalProps) {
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

  const isDeactivating = (policy.status || "active").toLowerCase() === "active";
  const policyName = policy.title || "Work from policy";

  return createPortal(
    <div
      className="policy-deactivate-modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        className="policy-deactivate-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-status-modal-title"
        aria-describedby="policy-status-modal-desc"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="policy-deactivate-modal-close"
          onClick={onClose}
          disabled={busy}
          aria-label="Close dialog"
        >
          <IconX width={16} height={16} aria-hidden="true" />
        </button>

        {isDeactivating ? (
          <div className="policy-deactivate-badge" aria-hidden="true">
            <IconDeactivatePolicy width={40} height={40} />
          </div>
        ) : (
          <div className="policy-deactivate-badge is-activate" aria-hidden="true">
            <IconPower width={32} height={32} strokeWidth={2.5} />
          </div>
        )}

        <h3 id="policy-status-modal-title" className="policy-deactivate-title">
          {isDeactivating ? "Deactivate Policy?" : "Activate Policy?"}
        </h3>

        <p id="policy-status-modal-desc" className="policy-deactivate-desc">
          {isDeactivating
            ? `${policyName} will be deactivated. It will no longer be visit or applicable to employees across entities.`
            : `${policyName} will be activated. This policy will be active and applicable to employees across entities again.`}
        </p>

        <div className="policy-deactivate-actions">
          <button
            type="button"
            className="policy-deactivate-btn-cancel"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={
              isDeactivating ? "policy-deactivate-btn-deactivate" : "policy-deactivate-btn-activate"
            }
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {isDeactivating
              ? busy
                ? "Deactivating…"
                : "Deactive Policy"
              : busy
                ? "Activating…"
                : "Activate Policy"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
