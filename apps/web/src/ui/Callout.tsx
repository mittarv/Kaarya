import { AlertCircle, AlertTriangle, Info, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

type Tone = "warning" | "info" | "danger";

type Props = {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  items?: string[];
  action?: { label: string; to?: string; href?: string };
  /** Show a small X to dismiss. Defaults to true. */
  dismissible?: boolean;
  onDismiss?: () => void;
  className?: string;
};

const ICONS = {
  warning: AlertTriangle,
  info: Info,
  danger: AlertCircle,
} as const;

export default function Callout({
  tone = "warning",
  title,
  children,
  items,
  action,
  dismissible = true,
  onDismiss,
  className,
}: Props) {
  const [open, setOpen] = useState(true);
  const Icon = ICONS[tone];

  if (!open) {
    return null;
  }

  return (
    <div className={`app-callout is-${tone}${className ? ` ${className}` : ""}`} role="status">
      <span className="app-callout-icon" aria-hidden>
        <Icon size={18} strokeWidth={2.2} />
      </span>
      <div className="app-callout-body">
        {title ? <strong className="app-callout-title">{title}</strong> : null}
        {children ? <p className="app-callout-copy">{children}</p> : null}
        {items?.length ? (
          <ul className="app-callout-chips">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
        {action?.to ? (
          <Link className="app-callout-action" to={action.to}>
            {action.label}
          </Link>
        ) : action?.href ? (
          <a className="app-callout-action" href={action.href}>
            {action.label}
          </a>
        ) : null}
      </div>
      {dismissible ? (
        <button
          type="button"
          className="app-callout-close"
          aria-label="Dismiss"
          onClick={() => {
            setOpen(false);
            onDismiss?.();
          }}
        >
          <X size={14} strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
