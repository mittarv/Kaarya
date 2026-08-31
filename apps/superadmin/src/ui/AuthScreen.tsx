import type { ReactNode } from "react";
import BrandMark from "./BrandMark";

type Props = {
  title: string;
  subtitle: string;
  productLabel?: string;
  headerHint?: string;
  headerHref?: string;
  headerLabel?: string;
  footer?: ReactNode;
  children: ReactNode;
};

export default function AuthScreen({
  title,
  subtitle,
  productLabel = "Instance console",
  headerHint,
  headerHref,
  headerLabel,
  footer,
  children,
}: Props) {
  return (
    <div className="auth-screen" data-theme="light">
      <header className="auth-screen-header">
        <div className="brand-lockup">
          <BrandMark size="sm" />
          <span className="brand-product">{productLabel}</span>
        </div>
        {headerHint && headerHref && headerLabel ? (
          <p className="auth-screen-nav">
            {headerHint}{" "}
            <a className="auth-screen-link" href={headerHref}>
              {headerLabel}
            </a>
          </p>
        ) : null}
      </header>

      <main className="auth-screen-main">
        <div className="auth-screen-copy">
          <h1>{title}</h1>
          <p className="auth-screen-subtitle">{subtitle}</p>
        </div>
        <div className="auth-screen-form">{children}</div>
      </main>

      {footer ? <footer className="auth-screen-footer">{footer}</footer> : null}
    </div>
  );
}
