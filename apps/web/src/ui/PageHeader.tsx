import type { ReactNode } from "react";
import BrandMark from "./BrandMark";

type Props = {
  kicker?: string;
  title: string;
  actions?: ReactNode;
};

export default function PageHeader({ kicker, title, actions }: Props) {
  return (
    <header className="page-header">
      <div className="page-header-copy">
        <div className="brand-lockup">
          <BrandMark size="sm" />
          <span className="brand-product">HRMS</span>
        </div>
        {kicker ? <p className="eyebrow">{kicker}</p> : null}
        <h1>{title}</h1>
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}
