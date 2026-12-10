import type { ReactNode } from "react";
import { brandAsset } from "../lib/brand";
import BrandMark from "./BrandMark";

type Props = {
  title: ReactNode;
  subtitle?: ReactNode;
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
  productLabel,
  headerHint,
  headerHref,
  headerLabel,
  footer,
  children,
}: Props) {
  return (
    <div className="auth-screen">
      <div className="auth-screen-decorations" aria-hidden="true">
        <div className="auth-arc-top-right" />
        <div className="auth-arc-bottom-left" />
        <img
          src={brandAsset("auth-leaves.png")}
          alt=""
          className="auth-leaves-graphic"
          draggable={false}
        />
      </div>

      <header className="auth-screen-header">
        <div className="brand-lockup">
          <BrandMark size="md" />
          {productLabel ? <span className="brand-product">{productLabel}</span> : null}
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
          {subtitle ? <p className="auth-screen-subtitle">{subtitle}</p> : null}
        </div>
        <div className="auth-screen-form">{children}</div>
      </main>

      {footer ? <footer className="auth-screen-footer">{footer}</footer> : null}
    </div>
  );
}
