import { AlertCircle, AlertTriangle, Info } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

type Tone = "warning" | "info" | "danger";

type Props = {
  tone?: Tone;
  title: string;
  children?: ReactNode;
  items?: string[];
  action?: { label: string; to?: string; href?: string };
};

const ICONS = {
  warning: AlertTriangle,
  info: Info,
  danger: AlertCircle,
} as const;

export default function Callout({ tone = "warning", title, children, items, action }: Props) {
  const Icon = ICONS[tone];
  return (
    <div className={`app-callout is-${tone}`} role="status">
      <span className="app-callout-icon" aria-hidden>
        <Icon size={18} strokeWidth={2.2} />
      </span>
      <div className="app-callout-body">
        <strong className="app-callout-title">{title}</strong>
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
    </div>
  );
}
