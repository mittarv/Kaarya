import type { ReactNode } from "react";
import AdminStatsStrip from "./AdminStatsStrip";
import { IconChevronRight } from "./icons";

type Crumb = {
  label: string;
};

type Props = {
  title: string;
  description?: string;
  crumbs?: Crumb[];
  actions?: ReactNode;
  showStats?: boolean;
};

export default function AdminPageHeader({
  title,
  description,
  crumbs,
  actions,
  showStats = false,
}: Props) {
  return (
    <header className="admin-page-header">
      {crumbs?.length ? (
        <nav className="admin-breadcrumbs" aria-label="Breadcrumb">
          <span>Superadmin</span>
          {crumbs.map((crumb, index) => (
            <span key={crumb.label} className="admin-breadcrumbs-item">
              <IconChevronRight className="admin-breadcrumbs-sep" width={14} height={14} />
              <span
                className={index === crumbs.length - 1 ? "admin-breadcrumbs-current" : undefined}
              >
                {crumb.label}
              </span>
            </span>
          ))}
        </nav>
      ) : null}
      <div className="admin-page-header-row">
        <div className="admin-page-header-copy">
          <h1>{title}</h1>
          {description ? <p className="admin-page-lede">{description}</p> : null}
        </div>
        {actions ? <div className="admin-page-actions">{actions}</div> : null}
      </div>
      {showStats ? <AdminStatsStrip /> : null}
    </header>
  );
}
