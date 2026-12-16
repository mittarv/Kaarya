import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

type Props = {
  onClose: () => void;
  title: string;
  subtitle?: string;
  badge?: ReactNode;
  mark?: ReactNode;
  footer?: ReactNode;
  className?: string;
  size?: "md" | "lg" | "xl";
  children: ReactNode;
};

export default function AdminModal({
  onClose,
  title,
  subtitle,
  badge,
  mark,
  footer,
  className,
  size = "md",
  children,
}: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="guide-overlay admin-modal-overlay" role="presentation" onClick={onClose}>
      <div
        className={`admin-modal admin-modal-${size}${className ? " " + className : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="admin-modal-header">
          <div className="admin-modal-header-main">
            {mark ? <div className="admin-modal-mark">{mark}</div> : null}
            <div className="admin-modal-header-copy">
              <div className="admin-modal-title-row">
                <h2 id="admin-modal-title">{title}</h2>
                {badge}
              </div>
              {subtitle ? <p className="admin-modal-subtitle">{subtitle}</p> : null}
            </div>
          </div>
          <button type="button" className="admin-modal-close" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                d="M18 6L6 18M6 6l12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        {children ? <div className="admin-modal-body">{children}</div> : null}

        {footer ? <footer className="admin-modal-footer">{footer}</footer> : null}
      </div>
    </div>,
    document.body,
  );
}
