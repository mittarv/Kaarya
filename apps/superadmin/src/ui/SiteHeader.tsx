import { useState, type ReactNode } from "react";
import BrandMark from "./BrandMark";

export type NavLink = { href: string; label: string };

type Props = {
  links?: NavLink[];
  cta?: ReactNode;
  badge?: string;
};

export default function SiteHeader({ links = [], cta, badge }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <header className={`site-header ${open ? "is-open" : ""}`}>
      <div className="site-header-bar">
        <a className="brand-lockup" href={import.meta.env.BASE_URL}>
          <BrandMark />
          <span className="brand-product">HRMS</span>
        </a>
        {links.length ? (
          <nav className="site-links" aria-label="Primary">
            {links.map((link) => (
              <a key={link.href} href={link.href} onClick={() => setOpen(false)}>
                {link.label}
              </a>
            ))}
          </nav>
        ) : null}
        <div className="site-header-actions">
          {badge ? <span className="brand-pill">{badge}</span> : null}
          {cta}
          {links.length ? (
            <button
              className="nav-toggle"
              type="button"
              aria-expanded={open}
              aria-controls="mobile-nav"
              onClick={() => setOpen((value) => !value)}
            >
              <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
              <i />
              <i />
              <i />
            </button>
          ) : null}
        </div>
      </div>
      {links.length ? (
        <nav id="mobile-nav" className="site-links-mobile" hidden={!open} aria-label="Mobile">
          {links.map((link) => (
            <a key={link.href} href={link.href} onClick={() => setOpen(false)}>
              {link.label}
            </a>
          ))}
        </nav>
      ) : null}
    </header>
  );
}
