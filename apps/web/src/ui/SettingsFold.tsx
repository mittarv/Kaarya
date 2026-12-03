import { type ReactNode, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

type Props = {
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  hint?: string;
  badge?: ReactNode;
  tone?: "default" | "accent" | "warning";
  children: ReactNode;
  defaultOpen?: boolean;
  /** When this becomes true, expand the fold (e.g. entering edit mode). */
  openWhen?: boolean;
  /** Nested inside another card — drops outer card chrome. */
  nested?: boolean;
  actions?: ReactNode;
  /** Render header actions even when the fold is collapsed. */
  alwaysShowActions?: boolean;
};

export default function SettingsFold({
  title,
  subtitle,
  icon,
  hint,
  badge,
  tone = "default",
  children,
  defaultOpen = false,
  openWhen = false,
  nested = false,
  actions,
  alwaysShowActions = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen || openWhen);
  const toggle = () => setOpen((current) => !current);
  const hasTitle = Boolean(title && title.trim());

  useEffect(() => {
    if (openWhen) {
      setOpen(true);
    }
  }, [openWhen]);

  const classes = [
    nested ? "settings-fold settings-fold-nested" : "card settings-fold",
    open ? "is-open" : "",
    tone !== "default" ? `is-${tone}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section className={classes}>
      {hasTitle ? (
        <div className="settings-fold-head">
          <button
            type="button"
            className="settings-fold-trigger"
            aria-expanded={open}
            onClick={toggle}
          >
            {icon ? <span className="settings-fold-icon-box">{icon}</span> : null}
            <span className="settings-fold-copy">
              <span className="settings-fold-title">
                <strong>{title}</strong>
              </span>
              {subtitle ? (
                <span className="settings-fold-subtitle">{subtitle}</span>
              ) : hint && open ? (
                <small className="hint">{hint}</small>
              ) : null}
            </span>
          </button>
          {(open || alwaysShowActions) && actions ? (
            <div className="settings-fold-head-actions">{actions}</div>
          ) : null}
          {badge ? <div className="settings-fold-badge-wrap">{badge}</div> : null}
          <button
            type="button"
            className="settings-fold-toggle"
            aria-expanded={open}
            aria-label={open ? `Collapse ${title ?? "section"}` : `Expand ${title ?? "section"}`}
            onClick={toggle}
          >
            <ChevronDown size={18} strokeWidth={2.2} aria-hidden />
          </button>
        </div>
      ) : null}
      {!hasTitle || open ? <div className="settings-fold-body">{children}</div> : null}
    </section>
  );
}
