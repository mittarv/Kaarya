import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import BrandMark from "./BrandMark";

type HeaderAction = {
  hint: string;
  label: string;
  to: string;
};

type Props = {
  title: string;
  subtitle: string;
  productLabel?: string;
  titleWrap?: boolean;
  headerAction?: HeaderAction;
  footer?: ReactNode;
  children: ReactNode;
};

export default function AuthScreen({
  title,
  subtitle,
  productLabel = "HRMS",
  titleWrap = false,
  headerAction,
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
        {headerAction ? (
          <p className="auth-screen-nav">
            {headerAction.hint}{" "}
            <Link className="auth-screen-link" to={headerAction.to}>
              {headerAction.label}
            </Link>
          </p>
        ) : null}
      </header>

      <main className="auth-screen-main">
        <div className={`auth-screen-copy${titleWrap ? " is-wrap" : ""}`}>
          <h1>{title}</h1>
          <p className="auth-screen-subtitle">{subtitle}</p>
        </div>
        <div className="auth-screen-form">{children}</div>
      </main>

      {footer ? <footer className="auth-screen-footer">{footer}</footer> : null}
    </div>
  );
}
