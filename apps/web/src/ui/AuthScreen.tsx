import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import BrandMark from "./BrandMark";

type HeaderAction = {
  hint: string;
  label: string;
  to: string;
};

type Props = {
  title: ReactNode;
  subtitle: ReactNode;
  productLabel?: string;
  titleWrap?: boolean;
  headerAction?: HeaderAction;
  footer?: ReactNode;
  children: ReactNode;
};

export default function AuthScreen({
  title,
  subtitle,
  productLabel,
  titleWrap = true,
  headerAction,
  footer,
  children,
}: Props) {
  return (
    <div className="auth-screen">
      <div className="auth-screen-decorations" aria-hidden="true">
        <div className="auth-arc-top-right" />
        <div className="auth-arc-bottom-left" />
        <img src="/auth-leaves.png" alt="" className="auth-leaves-graphic" draggable={false} />
      </div>

      <header className="auth-screen-header">
        <div className="brand-lockup">
          <BrandMark size="md" />
          {productLabel ? <span className="brand-product">{productLabel}</span> : null}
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
