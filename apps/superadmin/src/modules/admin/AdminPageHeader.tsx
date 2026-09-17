import type { ReactNode } from "react";
import AdminStatsStrip from "./AdminStatsStrip";

type Props = {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  showStats?: boolean;
};

export default function AdminPageHeader({ title, description, actions, showStats = false }: Props) {
  return (
    <header className="admin-page-header">
      <div className="admin-page-header-row">
        <div className="admin-page-header-copy">
          <h1>{title}</h1>
          {description ? (
            typeof description === "string" ? (
              <p className="admin-page-lede">{description}</p>
            ) : (
              <div className="admin-page-lede">{description}</div>
            )
          ) : null}
        </div>
        {actions ? <div className="admin-page-actions">{actions}</div> : null}
      </div>
      {showStats ? <AdminStatsStrip /> : null}
    </header>
  );
}
