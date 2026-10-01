import { useEffect, type ReactNode } from "react";

type Props = {
  title: string;
  subtitle?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
};

export default function Drawer({ title, subtitle, onClose, footer, children }: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="sa-scrim" onClick={onClose} />
      <aside
        className="sa-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sa-drawer-title"
      >
        <div className="sa-drawer-head">
          <div>
            <h2 id="sa-drawer-title">{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="sa-kebab" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="sa-drawer-body">{children}</div>
        {footer ? <div className="sa-drawer-foot">{footer}</div> : null}
      </aside>
    </>
  );
}
