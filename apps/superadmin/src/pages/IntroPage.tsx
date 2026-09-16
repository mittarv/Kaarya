import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import BrandMark from "../ui/BrandMark";

const PLATFORM_HOME = "/platform/overview";
const INSTALL_COMMAND = "docker compose up -d";

const NAV = [
  { href: "#product", label: "Product" },
  { href: "#architecture", label: "Architecture" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#open-source", label: "Open source" },
] as const;

const LAYERS = {
  organization: {
    title: "Organization",
    body: "The install itself. First account is Org Superadmin. Owns SMTP, signup policy, and the entity list.",
  },
  entity: {
    title: "Entity",
    body: "A company account with its own branding, entity admins, and invited users. Companies sit inside it.",
  },
  company: {
    title: "Company",
    body: "A legal employer inside the entity. Payroll and leave calendars belong here.",
  },
} as const;

type LayerId = keyof typeof LAYERS;

type Props = {
  setupDone?: boolean;
  isSuperadmin?: boolean;
};

export default function IntroPage({ setupDone = false, isSuperadmin = false }: Props) {
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [layer, setLayer] = useState<LayerId>("organization");
  const [copied, setCopied] = useState(false);
  const copiedResetRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (copiedResetRef.current !== undefined) {
        window.clearTimeout(copiedResetRef.current);
      }
    };
  }, []);

  const goPlatform = () => navigate(PLATFORM_HOME);
  const startSetup = () => navigate("/setup");
  const startLogin = () => navigate("/login");

  const primary = isSuperadmin
    ? { label: "Open platform", onClick: goPlatform }
    : setupDone
      ? { label: "Sign in to this instance", onClick: startLogin }
      : { label: "Begin setup", onClick: startSetup };

  const headerPrimary = isSuperadmin
    ? { label: "Open platform", onClick: goPlatform }
    : setupDone
      ? { label: "Sign in", onClick: startLogin }
      : { label: "Get started", onClick: startSetup };

  const secondary = isSuperadmin
    ? null
    : setupDone
      ? null
      : { label: "Sign in", onClick: startLogin };

  const copyInstall = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND);
      setCopied(true);
      if (copiedResetRef.current !== undefined) {
        window.clearTimeout(copiedResetRef.current);
      }
      copiedResetRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="landing">
      <header className="landing-header">
        <div className="landing-header-inner">
          <a className="landing-brand" href={import.meta.env.BASE_URL} onClick={closeMenu}>
            <BrandMark size="sm" />
            <span>HRMS</span>
          </a>
          <nav className="landing-nav" aria-label="Primary navigation">
            {NAV.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
          </nav>
          <div className="landing-header-actions">
            {secondary ? (
              <button
                type="button"
                className="landing-btn landing-btn-ghost"
                onClick={secondary.onClick}
              >
                {secondary.label}
              </button>
            ) : null}
            <button type="button" className="landing-btn" onClick={headerPrimary.onClick}>
              {headerPrimary.label}
            </button>
            <button
              className="landing-nav-toggle"
              type="button"
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-nav"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span className="sr-only">{menuOpen ? "Close menu" : "Open menu"}</span>
              <i />
              <i />
              <i />
            </button>
          </div>
        </div>
        <nav
          id="landing-mobile-nav"
          className="landing-nav-mobile"
          hidden={!menuOpen}
          aria-label="Mobile"
        >
          {NAV.map((item) => (
            <a key={item.href} href={item.href} onClick={closeMenu}>
              {item.label}
            </a>
          ))}
        </nav>
      </header>

      <main>
        <section className="landing-hero">
          <div className="landing-hero-grid">
            <div className="landing-hero-copy">
              <p className="landing-status">
                <span className="landing-status-dot" />
                Instance ready · self-hosted
              </p>
              <p className="landing-kicker">Open-source HRMS</p>
              <h1>HR infrastructure you actually own.</h1>
              <p className="landing-lede">
                Self-hosted, modular, AGPL-3.0. Runs on your box, on your terms.
              </p>
              <div className="landing-actions">
                <button type="button" className="landing-btn" onClick={primary.onClick}>
                  {primary.label}
                </button>
                {secondary ? (
                  <button
                    type="button"
                    className="landing-btn landing-btn-outline"
                    onClick={secondary.onClick}
                  >
                    {secondary.label}
                  </button>
                ) : null}
              </div>
            </div>
            <div className="landing-hero-visual" aria-hidden>
              <div className="landing-browser">
                <div className="landing-browser-bar">
                  <span />
                  <span />
                  <span />
                  <code>HRMS</code>
                </div>
                <div className="landing-browser-body">
                  <div className="landing-browser-main">
                    <div className="landing-skel landing-skel-title" />
                    <div className="landing-skel landing-skel-card is-tall" />
                    <div className="landing-browser-split">
                      <div className="landing-skel landing-skel-card" />
                      <div className="landing-skel landing-skel-card" />   
                    </div>
                  </div>
                  <div className="landing-browser-side">
                    <div className="landing-skel landing-skel-entity" />
                    <div className="landing-skel landing-skel-card" />
                    <div className="landing-skel landing-skel-card is-short" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="product" className="landing-section">
          <div className="landing-section-head">
            <div>
              <p className="landing-mono">Why this shape</p>
              <h2>Built to stay yours.</h2>
            </div>
            <p className="landing-aside">
              Infrastructure that keeps your data close, your modules focused, and your architecture
              inspectable.
            </p>
          </div>
          <div className="landing-cards">
            <article>
              <ServerIcon />
              <h3>Self-hosted</h3>
              <p>Your data stays on the instance you run. No forced SaaS tenancy.</p>
            </article>
            <article>
              <SlidersIcon />
              <h3>Modular</h3>
              <p>Leave, attendance, payroll, and more turn on per entity when you need them.</p>
            </article>
            <article>
              <BracketsIcon />
              <h3>Open source</h3>
              <p>
                AGPL-3.0-or-later. Inspect it, extend it, and keep the same architecture for a
                commercial edition later.
              </p>
            </article>
          </div>
        </section>

        <section id="architecture" className="landing-band">
          <div className="landing-arch">
            <div>
              <p className="landing-mono">Architecture</p>
              <h2>Three layers. One organization.</h2>
            </div>
            <div className="landing-arch-panel">
              <div className="landing-arch-diagram">
                <div className={`landing-plane${layer === "organization" ? " is-active" : ""}`}>
                  <button
                    type="button"
                    onClick={() => setLayer("organization")}
                    aria-pressed={layer === "organization"}
                  >
                    <span className="landing-mono">Organization</span>
                    <p>The install itself.</p>
                  </button>
                  <div className="landing-plane-inner">
                    <button
                      type="button"
                      className={layer === "entity" ? "is-active" : ""}
                      onClick={() => setLayer("entity")}
                      aria-pressed={layer === "entity"}
                    >
                      <span className="landing-mono">Entity</span>
                      <p>A company account.</p>
                    </button>
                    <div className="landing-plane-inner landing-plane-company">
                      <button
                        type="button"
                        className={layer === "company" ? "is-active" : ""}
                        onClick={() => setLayer("company")}
                        aria-pressed={layer === "company"}
                      >
                        <span className="landing-mono">Company</span>
                        <p>A legal employer.</p>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <div className="landing-arch-copy">
                <h3>{LAYERS[layer].title}</h3>
                <p>{LAYERS[layer].body}</p>
              </div>
            </div>
          </div>
        </section>

        <section id="how-it-works" className="landing-section">
          <p className="landing-mono">How it works</p>
          <h2>One command to your own hardware.</h2>
          <ol className="landing-steps">
            <li>
              <span>01</span>
              <h3>Run the install</h3>
              <p>One command, your own hardware or VPS.</p>
            </li>
            <li>
              <span>02</span>
              <h3>Create your organization</h3>
              <p>First account becomes Superadmin; set SMTP and signup policy.</p>
            </li>
            <li>
              <span>03</span>
              <h3>Add entities</h3>
              <p>Invite admins and map the legal structure you already run.</p>
            </li>
            <li>
              <span>04</span>
              <h3>Turn on what you need</h3>
              <p>People, structure, leave, and access stay on the entity that owns them.</p>
            </li>
          </ol>
        </section>

        <section id="open-source" className="landing-section landing-open">
          <div>
            <p className="landing-mono">Open source</p>
            <h2>A system you can inspect.</h2>
            <p className="landing-lede">
              AGPL-3.0-or-later. Inspect it, extend it, and keep the same architecture for a
              commercial edition later.
            </p>
            <span className="landing-license">AGPL-3.0-or-later</span>
          </div>
          <div className="landing-terminal">
            <div className="landing-terminal-head">
              <TerminalIcon />
              <span>install.sh</span>
            </div>
            <code>{INSTALL_COMMAND}</code>
            <div className="landing-terminal-foot">
              <span>Run on your own infrastructure.</span>
              <button type="button" className="landing-copy" onClick={() => void copyInstall()}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        </section>

        <section id="sign-in" className="landing-cta">
          <h2>Your instance, your architecture.</h2>
          <p>
            {isSuperadmin
              ? "Manage entities, email, and authentication for this organization."
              : setupDone
                ? "There is no hosted trial — you sign in to your own instance."
                : "Create the Organization Superadmin next. Email, password, then SMTP."}
          </p>
          <div className="landing-actions">
            <button type="button" className="landing-btn" onClick={primary.onClick}>
              {isSuperadmin ? "Open platform" : setupDone ? "Sign in" : "Begin setup"}
            </button>
            {secondary ? (
              <button
                type="button"
                className="landing-btn landing-btn-ghost"
                onClick={secondary.onClick}
              >
                Already an admin? Sign in
              </button>
            ) : null}
          </div>
        </section>
      </main>

      <footer className="landing-foot">
        <p>A Mitt Arv product</p>
        <p>AGPL-3.0-or-later</p>
      </footer>
    </div>
  );
}

function ServerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="4" width="18" height="6" rx="1.5" />
      <rect x="3" y="14" width="18" height="6" rx="1.5" />
      <circle cx="7" cy="7" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h10" />
      <path d="M16 7h4" />
      <path d="M4 17h4" />
      <path d="M10 17h10" />
      <circle cx="15" cy="7" r="2.2" />
      <circle cx="9" cy="17" r="2.2" />
    </svg>
  );
}

function BracketsIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 5H6v14h2" />
      <path d="M16 5h2v14h-2" />
    </svg>
  );
}

function TerminalIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 8l5 4-5 4" />
      <path d="M12 16h7" />
    </svg>
  );
}
